/**
 * RigLine Pro DDR Ingestion — API RP 9B Reconciliation & Batch Staging Engine
 *
 * Takes structured daily drilling report extractions (from 1 to 80+ files),
 * normalizes units, verifies math against API RP 9B, detects duplicates,
 * flags missing cuts / reel footage mismatches / ton-mile deltas,
 * and builds a deterministic `StagedBatch` with before/after reel KPIs.
 */

import crypto from 'node:crypto';
import {
  calcBuoyancyFactor,
  calcDesignFactor,
  calculateOperationTonMiles,
  getSlipCutStatus,
  recomputeReelStatsFromLogs,
  toCanonical,
} from '../../src/engine';
import type {
  BhaPreset,
  BhaSection,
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
} from '../../src/types/domain';
import { generateAgentId } from '../core/transport';

export interface DdrExtractedOperationInput {
  timestamp?: string;
  tour?: TourType;
  operationType: OperationType;
  isOneWay?: boolean;
  inputMode?: OperationInputMode;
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
  notes?: string;
}

export interface DdrExtractedSlipCutInput {
  timestamp?: string;
  tour?: TourType;
  action: SlipCutAction;
  slippedLength: number;
  cutLength?: number;
  notes?: string;
}

export interface DdrExtractedDayInput {
  date: string; // YYYY-MM-DD or ISO
  sourceFile: string;
  wellName?: string;
  unitSystem?: UnitSystem;
  reportedRemainingLength?: number;
  reportedDailyTonMiles?: number;
  reportedCumulativeTonMiles?: number;
  bhaName?: string;
  operations?: DdrExtractedOperationInput[];
  slipCuts?: DdrExtractedSlipCutInput[];
}

export interface ReconcileDdrParams {
  workspaceId: string;
  rig: Rig;
  reel: Reel;
  existingOperations: readonly OperationEntry[];
  existingSlipCuts: readonly SlipCutEvent[];
  extractedDays: readonly DdrExtractedDayInput[];
  actorUid: string;
  actorName: string;
  agentClient?: string;
  title?: string;
}

function normalizeDateIso(dateRaw: string, tour: TourType, offsetMinutes = 0): string {
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw.trim())
    ? `${dateRaw.trim()}T${tour === 'day' ? '12:00:00' : '23:30:00'}.000Z`
    : dateRaw.trim();
  const parsed = Date.parse(baseDate);
  const ms = Number.isFinite(parsed) ? parsed + offsetMinutes * 60_000 : Date.now();
  return new Date(ms).toISOString();
}

function computeDedupeHash(parts: Array<string | number | undefined>): string {
  const normalized = parts.map((p) => String(p ?? '').trim().toLowerCase()).join('|');
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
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

export function reconcileDdrBatch(params: ReconcileDdrParams): StagedBatch {
  const { workspaceId, rig, reel } = params;
  const now = new Date().toISOString();
  const batchId = generateAgentId('batch');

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

  // Also index existing ops by date|opType|depths in case previous entries came from UI without dedupeHash
  for (const op of params.existingOperations) {
    existingOpHashes.add(
      computeDedupeHash([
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
      computeDedupeHash([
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
  const seenPresetSignatures = new Set<string>();
  const sourceFiles = new Set<string>();
  let skippedDuplicates = 0;

  // Baseline reel state before this batch
  const baselineReplay = recomputeReelStatsFromLogs(
    reel,
    params.existingOperations,
    params.existingSlipCuts,
  );
  const beforeStats = toBatchStats(baselineReplay.reel, rig);

  let runningExpectedRemainingFt = baselineReplay.reel.remainingLengthFt;
  let lastReportedRemainingFt: number | null = null;
  let maxDrilledDepthFt = params.existingOperations.reduce(
    (max, o) => (o.operationType === 'drilling' ? Math.max(max, o.depthToFt) : max),
    0,
  );
  let prevDayDateMs: number | null = null;

  for (const day of sortedDays) {
    const dayDateMs = Date.parse(day.date.slice(0, 10) + 'T00:00:00.000Z');
    if (prevDayDateMs !== null && Number.isFinite(dayDateMs)) {
      const gapDays = Math.round((dayDateMs - prevDayDateMs) / 86_400_000);
      if (gapDays > 1) {
        issues.push({
          severity: 'warning',
          code: 'DDR_GAP',
          message: `Missing ${gapDays - 1} daily report(s) before ${day.date} (${day.sourceFile}).`,
          sourceFile: day.sourceFile,
          date: day.date,
        });
      }
    }
    if (Number.isFinite(dayDateMs)) prevDayDateMs = dayDateMs;
    const unitSys: UnitSystem = day.unitSystem ?? 'imperial';
    const fileLabel = day.sourceFile.slice(0, 260);
    if (fileLabel) sourceFiles.add(fileLabel);

    const dayOps = day.operations ?? [];
    const dayScs = day.slipCuts ?? [];
    let dayCalculatedTm = 0;
    let dayCutFt = 0;

    dayOps.forEach((rawOp, opIdx) => {
      const tour: TourType = rawOp.tour === 'night' ? 'night' : 'day';
      const ts = rawOp.timestamp
        ? normalizeDateIso(rawOp.timestamp, tour, opIdx)
        : normalizeDateIso(day.date, tour, opIdx);

      const depthFromFt = toCanonical(Math.max(0, rawOp.depthFrom ?? 0), 'length', unitSys);
      const depthToFt = toCanonical(Math.max(0, rawOp.depthTo ?? 0), 'length', unitSys);
      const standLengthFt = toCanonical(
        rawOp.standLength ?? (unitSys === 'metric' ? 28.35 : rig.defaultStandLengthFt),
        'length',
        unitSys,
      );
      const mudWeightPpg =
        rawOp.mudWeight !== undefined
          ? toCanonical(rawOp.mudWeight, 'mudWeight', unitSys)
          : 10.0;

      if (rawOp.mudWeight === undefined) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_MUD_WEIGHT',
          message: `Missing mud weight in ${day.sourceFile} (${day.date}); defaulted to 10.0 ppg.`,
          sourceFile: day.sourceFile,
          date: day.date,
        });
      }

      if (rawOp.operationType === 'drilling' && depthToFt > 0) {
        if (maxDrilledDepthFt > 0 && depthToFt + 50 < maxDrilledDepthFt) {
          issues.push({
            severity: 'warning',
            code: 'DEPTH_REGRESSION',
            message: `Drilling depth ${depthToFt.toFixed(0)} ft on ${day.date} is shallower than prior max ${maxDrilledDepthFt.toFixed(0)} ft (sidetrack or typo?).`,
            sourceFile: day.sourceFile,
            date: day.date,
          });
        }
        maxDrilledDepthFt = Math.max(maxDrilledDepthFt, depthToFt);
      }

      const dpWeightLbFt =
        rawOp.drillPipeWeight !== undefined
          ? toCanonical(rawOp.drillPipeWeight, 'pipeWeight', unitSys)
          : 19.5;
      const blockWeightLbs =
        rawOp.travelingBlockWeight !== undefined
          ? toCanonical(rawOp.travelingBlockWeight, 'weight', unitSys)
          : rig.travelingBlockWeightLbs;
      const excessBhaLbs =
        rawOp.excessBhaWeight !== undefined
          ? toCanonical(rawOp.excessBhaWeight, 'weight', unitSys)
          : 0;

      const bhaSections: BhaSection[] | undefined = rawOp.bhaSections?.slice(0, 25).map((s, i) => ({
        id: `sec_${batchId}_${opIdx}_${i}`,
        name: s.name.slice(0, 120),
        type: s.type,
        lengthFt: toCanonical(Math.max(0, s.length), 'length', unitSys),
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

      const dedupeHash = computeDedupeHash([
        reel.id,
        ts.slice(0, 10),
        tour,
        rawOp.operationType,
        Math.round(depthFromFt),
        Math.round(depthToFt),
      ]);

      if (existingOpHashes.has(dedupeHash)) {
        skippedDuplicates++;
        issues.push({
          severity: 'info',
          code: 'DUPLICATE_SKIPPED',
          message: `Skipped duplicate ${rawOp.operationType} on ${day.date} (${Math.round(depthFromFt)}->${Math.round(depthToFt)} ft) from ${day.sourceFile}.`,
          sourceFile: day.sourceFile,
          date: day.date,
        });
        return;
      }
      existingOpHashes.add(dedupeHash);

      const strokeLengthFt =
        rawOp.strokeLength !== undefined ? toCanonical(rawOp.strokeLength, 'length', unitSys) : undefined;
      const hookLoadLbs =
        rawOp.hookLoad !== undefined ? toCanonical(rawOp.hookLoad, 'weight', unitSys) : undefined;
      const manualTonMiles =
        rawOp.reportedTonMiles !== undefined
          ? toCanonical(rawOp.reportedTonMiles, 'tonMiles', unitSys)
          : undefined;

      const calc = calculateOperationTonMiles({
        operationType: rawOp.operationType,
        inputMode,
        isOneWay: rawOp.isOneWay,
        depthFromFt,
        depthToFt,
        standLengthFt,
        mudWeightPpg,
        buoyancyFactorOverride: rawOp.buoyancyFactorOverride,
        drillPipeWeightLbFt: dpWeightLbFt,
        travelingBlockWeightLbs: blockWeightLbs,
        excessBhaWeightLbs: excessBhaLbs,
        drillingFactor: rawOp.drillingFactor ?? rig.defaultDrillingFactor,
        bhaSections,
        cycleCount: rawOp.cycleCount,
        strokeLengthFt,
        hookLoadLbs,
        manualTonMiles,
      });

      const finalTonMiles = calc.tonMiles;
      dayCalculatedTm += finalTonMiles;

      if (
        rawOp.reportedTonMiles !== undefined &&
        inputMode !== 'manual' &&
        finalTonMiles > 0
      ) {
        const repTm = toCanonical(rawOp.reportedTonMiles, 'tonMiles', unitSys);
        const delta = Math.abs(finalTonMiles - repTm);
        const pct = (delta / Math.max(1, finalTonMiles)) * 100;
        if (delta > 1.0 && pct > 5) {
          issues.push({
            severity: 'warning',
            code: 'TON_MILE_DELTA',
            message: `${day.date} (${rawOp.operationType}): DDR reported ${repTm.toFixed(1)} TM vs API RP 9B ${finalTonMiles.toFixed(1)} TM (Δ ${delta.toFixed(1)} TM / ${pct.toFixed(1)}%).`,
            sourceFile: day.sourceFile,
            date: day.date,
          });
        }
      }

      if (hookLoadLbs && hookLoadLbs > 0) {
        const df = calcDesignFactor({
          ropeDiameterIn: reel.ropeDiameterIn,
          grade: reel.grade,
          hookLoadLbs,
          numberOfLines: rig.numberOfLines,
        });
        if (df.designFactor < 3.0) {
          issues.push({
            severity: 'warning',
            code: 'LOW_DESIGN_FACTOR',
            message: `${day.date}: Fast-line design factor ${df.designFactor.toFixed(2)} below 3.0 at ${Math.round(hookLoadLbs)} lbs hook load.`,
            sourceFile: day.sourceFile,
            date: day.date,
          });
        }
      }

      // Track unique BHA presets discovered in DDRs
      if (bhaSections && bhaSections.length > 0) {
        const sig = bhaSections.map((s) => `${s.type}:${Math.round(s.lengthFt)}:${Math.round(s.weightPerFtLbs ?? 0)}`).join(';');
        if (!seenPresetSignatures.has(sig)) {
          seenPresetSignatures.add(sig);
          proposedPresets.push({
            id: generateAgentId('bha'),
            workspaceId,
            rigId: rig.id,
            name: (day.bhaName || `DDR BHA (${day.date})`).slice(0, 120),
            drillPipeWeightLbFt: dpWeightLbFt,
            standLengthFt,
            sections: bhaSections,
            notes: `Extracted from ${day.sourceFile}`,
            updatedAt: now,
          });
        }
      }

      newOps.push({
        id: generateAgentId('op'),
        workspaceId,
        rigId: rig.id,
        reelId: reel.id,
        wellName: (day.wellName || rig.wellName || '').slice(0, 160),
        timestamp: ts,
        tour,
        operationType: rawOp.operationType,
        isOneWay: rawOp.isOneWay,
        inputMode,
        depthFromFt,
        depthToFt,
        standLengthFt,
        mudWeightPpg,
        buoyancyFactor: calc.buoyancyFactor ?? calcBuoyancyFactor(mudWeightPpg),
        drillPipeWeightLbFt: dpWeightLbFt,
        buoyedPipeWeightLbFt: calc.buoyedPipeWeightLbFt,
        travelingBlockWeightLbs: blockWeightLbs,
        excessBhaWeightLbs: calc.excessBhaWeightLbs,
        drillingFactor: rawOp.operationType === 'drilling' ? (rawOp.drillingFactor ?? rig.defaultDrillingFactor) : undefined,
        bhaSections,
        cycleCount: rawOp.cycleCount,
        strokeLengthFt,
        hookLoadLbs,
        tonMiles: Number(finalTonMiles.toFixed(4)),
        cumulativeReelTonMiles: 0,
        tonMilesSinceLastSlipAfter: 0,
        tonMilesSinceLastCutAfter: 0,
        notes: rawOp.notes?.slice(0, 2000),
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
      const delta = Math.abs(dayCalculatedTm - repDaily);
      const pct = (delta / Math.max(1, dayCalculatedTm)) * 100;
      if (delta > 2.0 && pct > 5) {
        issues.push({
          severity: 'warning',
          code: 'TON_MILE_DELTA',
          message: `${day.date}: Daily DDR total ${repDaily.toFixed(1)} TM differs from API RP 9B sum ${dayCalculatedTm.toFixed(1)} TM (Δ ${delta.toFixed(1)} TM).`,
          sourceFile: day.sourceFile,
          date: day.date,
        });
      }
    }

    dayScs.forEach((rawSc, scIdx) => {
      const tour: TourType = rawSc.tour === 'night' ? 'night' : 'day';
      const ts = rawSc.timestamp
        ? normalizeDateIso(rawSc.timestamp, tour, 30 + scIdx)
        : normalizeDateIso(day.date, tour, 30 + scIdx);
      const slippedLengthFt = toCanonical(Math.max(0, rawSc.slippedLength), 'length', unitSys);
      const cutLengthFt =
        rawSc.action === 'slip_and_cut'
          ? toCanonical(Math.max(0, rawSc.cutLength ?? 0), 'length', unitSys)
          : 0;

      const dedupeHash = computeDedupeHash([
        reel.id,
        ts.slice(0, 10),
        tour,
        rawSc.action,
        Math.round(slippedLengthFt),
        Math.round(cutLengthFt),
      ]);

      if (existingScHashes.has(dedupeHash)) {
        skippedDuplicates++;
        issues.push({
          severity: 'info',
          code: 'DUPLICATE_SKIPPED',
          message: `Skipped duplicate ${rawSc.action} on ${day.date} from ${day.sourceFile}.`,
          sourceFile: day.sourceFile,
          date: day.date,
        });
        return;
      }
      existingScHashes.add(dedupeHash);

      dayCutFt += cutLengthFt;
      runningExpectedRemainingFt = Math.max(0, runningExpectedRemainingFt - cutLengthFt);

      newSlipCuts.push({
        id: generateAgentId('sc'),
        workspaceId,
        rigId: rig.id,
        reelId: reel.id,
        timestamp: ts,
        tour,
        action: rawSc.action,
        slippedLengthFt,
        cutLengthFt,
        tonMilesAtEvent: 0,
        tonMilesSincePrevSlip: 0,
        tonMilesSincePrevCut: 0,
        remainingLengthAfterFt: 0,
        notes: rawSc.notes?.slice(0, 2000),
        createdByUid: params.actorUid,
        createdByName: params.actorName,
        source: 'ddr_import',
        agentBatchId: batchId,
        sourceFile: fileLabel,
        dedupeHash,
      });
    });

    // Reel Footage / Missing Cut Reconciliation
    if (day.reportedRemainingLength !== undefined) {
      const repRemFt = toCanonical(day.reportedRemainingLength, 'length', unitSys);
      if (lastReportedRemainingFt !== null) {
        const reportedDrop = lastReportedRemainingFt - repRemFt;
        if (reportedDrop > 10 && dayCutFt === 0) {
          issues.push({
            severity: 'error',
            code: 'MISSING_CUT_SUSPECTED',
            message: `${day.date} (${day.sourceFile}): Reported reel remaining dropped by ${reportedDrop.toFixed(0)} ft (${lastReportedRemainingFt.toFixed(0)} -> ${repRemFt.toFixed(0)} ft) with NO Slip & Cut logged!`,
            sourceFile: day.sourceFile,
            date: day.date,
            suggestedFix: {
              action: 'slip_and_cut',
              cutLengthFt: Number(reportedDrop.toFixed(1)),
              date: day.date,
            },
          });
        }
      }
      lastReportedRemainingFt = repRemFt;

      const mismatch = Math.abs(repRemFt - runningExpectedRemainingFt);
      if (mismatch > 15) {
        issues.push({
          severity: 'warning',
          code: 'REEL_LENGTH_MISMATCH',
          message: `${day.date}: DDR reports ${repRemFt.toFixed(0)} ft remaining vs calculated ${runningExpectedRemainingFt.toFixed(0)} ft (Δ ${mismatch.toFixed(0)} ft).`,
          sourceFile: day.sourceFile,
          date: day.date,
        });
      }
    }
  }

  // Final simulated replay combining existing + newly extracted records
  const combinedOps = [...params.existingOperations, ...newOps];
  const combinedScs = [...params.existingSlipCuts, ...newSlipCuts];
  const simulated = recomputeReelStatsFromLogs(reel, combinedOps, combinedScs);
  const afterStats = toBatchStats(simulated.reel, rig);

  // Copy computed snapshots onto newOps / newSlipCuts for clear review display
  const simOpById = new Map(simulated.operations.map((o) => [o.id, o]));
  const simScById = new Map(simulated.slipCuts.map((s) => [s.id, s]));

  const hydratedOps = newOps.map((o) => simOpById.get(o.id) ?? o);
  const hydratedScs = newSlipCuts.map((s) => simScById.get(s.id) ?? s);

  return {
    id: batchId,
    workspaceId,
    rigId: rig.id,
    reelId: reel.id,
    title:
      params.title?.slice(0, 200) ||
      `DDR Import (${sortedDays.length} days / ${sourceFiles.size} files)`,
    sourceType: 'ddr_import',
    agentClient: (params.agentClient || 'RigLine DDR Analyst').slice(0, 120),
    status: 'pending_review',
    fileCount: sourceFiles.size || sortedDays.length,
    sourceFiles: Array.from(sourceFiles).slice(0, 500),
    operations: hydratedOps.slice(0, 500),
    slipCuts: hydratedScs.slice(0, 200),
    bhaPresets: proposedPresets.slice(0, 50),
    skippedDuplicates,
    issues: issues.slice(0, 500),
    beforeStats,
    afterStats,
    createdByUid: params.actorUid,
    createdByName: params.actorName,
    createdAt: now,
    updatedAt: now,
  };
}
