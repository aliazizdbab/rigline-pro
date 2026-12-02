/**
 * RigLine Pro Agent Analytics — Burn-Rate Forecasting, Performance & Logbook Integrity Auditor
 */

import { calcDesignFactor, getSlipCutStatus } from '../../src/engine';
import type {
  LogbookIntegrityAudit,
  OperationEntry,
  OperationType,
  ReconciliationIssue,
  Reel,
  ReelAnalyticsReport,
  Rig,
  SlipCutEvent,
} from '../../src/types/domain';

function computeBurnRate(ops: readonly OperationEntry[], windowDays?: number, refNowMs = Date.now()): number {
  const filtered =
    windowDays !== undefined
      ? ops.filter((o) => {
          const ts = Date.parse(o.timestamp);
          return Number.isFinite(ts) && refNowMs - ts <= windowDays * 86_400_000;
        })
      : ops;

  if (filtered.length === 0) return 0;

  let minTs = Infinity;
  let maxTs = -Infinity;
  let sumTm = 0;
  for (const op of filtered) {
    const ts = Date.parse(op.timestamp);
    if (Number.isFinite(ts)) {
      if (ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
    }
    sumTm += Math.max(0, op.tonMiles);
  }

  const spanDays = Math.max(1, (maxTs - minTs) / 86_400_000);
  return Number((sumTm / spanDays).toFixed(2));
}

export function analyzeReelPerformance(params: {
  rig: Rig;
  reel: Reel;
  operations: readonly OperationEntry[];
  slipCuts: readonly SlipCutEvent[];
  nowIso?: string;
}): ReelAnalyticsReport {
  const { rig, reel } = params;
  const nowMs = params.nowIso ? Date.parse(params.nowIso) : Date.now();
  const reelOps = params.operations.filter((o) => o.reelId === reel.id);
  const reelScs = params.slipCuts.filter((s) => s.reelId === reel.id);
  const status = getSlipCutStatus(reel, rig.stringUpLengthFt);

  const burn7d = computeBurnRate(reelOps, 7, nowMs);
  const burn30d = computeBurnRate(reelOps, 30, nowMs);
  const burnOverall = computeBurnRate(reelOps, undefined, nowMs);
  const activeBurnRate = burn7d > 0 ? burn7d : burn30d > 0 ? burn30d : burnOverall;

  const addDaysIso = (days: number | undefined): string | undefined => {
    if (days === undefined || !Number.isFinite(days)) return undefined;
    return new Date(nowMs + Math.max(0, days) * 86_400_000).toISOString().slice(0, 10);
  };

  let daysToNextSlip: number | undefined;
  let daysToNextCut: number | undefined;
  let daysToExhaustion: number | undefined;

  if (activeBurnRate > 0) {
    daysToNextSlip = Number((status.remainingTonMilesToSlip / activeBurnRate).toFixed(1));
    daysToNextCut = Number((status.remainingTonMilesToCut / activeBurnRate).toFixed(1));
    if (status.estimatedCutsRemaining > 0 && reel.program.targetTonMilesPerCut > 0) {
      const totalRemainingServiceTm =
        status.remainingTonMilesToCut +
        Math.max(0, status.estimatedCutsRemaining - 1) * reel.program.targetTonMilesPerCut;
      daysToExhaustion = Number((totalRemainingServiceTm / activeBurnRate).toFixed(1));
    }
  }

  const tourBreakdown = {
    day: { count: 0, tonMiles: 0 },
    night: { count: 0, tonMiles: 0 },
  };
  const opBuckets = new Map<OperationType, { count: number; tonMiles: number }>();

  let totalOpTm = 0;
  for (const op of reelOps) {
    const tm = Math.max(0, op.tonMiles);
    totalOpTm += tm;
    const tKey = op.tour === 'night' ? 'night' : 'day';
    tourBreakdown[tKey].count += 1;
    tourBreakdown[tKey].tonMiles = Number((tourBreakdown[tKey].tonMiles + tm).toFixed(2));

    const prev = opBuckets.get(op.operationType) ?? { count: 0, tonMiles: 0 };
    prev.count += 1;
    prev.tonMiles = Number((prev.tonMiles + tm).toFixed(2));
    opBuckets.set(op.operationType, prev);
  }

  const operationBreakdown = Array.from(opBuckets.entries())
    .map(([operationType, v]) => ({
      operationType,
      count: v.count,
      tonMiles: v.tonMiles,
      sharePct: totalOpTm > 0 ? Number(((v.tonMiles / totalOpTm) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.tonMiles - a.tonMiles);

  const totalCutTm = reelScs
    .filter((s) => s.action === 'slip_and_cut')
    .reduce((acc, s) => acc + s.tonMilesSincePrevCut, 0);
  const actualTmPerFtCut =
    reel.totalCutFt > 0 ? Number((totalCutTm / reel.totalCutFt).toFixed(2)) : undefined;

  return {
    rigId: rig.id,
    rigName: rig.name,
    reelId: reel.id,
    reelSerial: reel.serialNumber,
    generatedAt: new Date(nowMs).toISOString(),
    totalTonMiles: Number(reel.totalTonMiles.toFixed(2)),
    remainingLengthFt: Number(reel.remainingLengthFt.toFixed(1)),
    totalCutFt: Number(reel.totalCutFt.toFixed(1)),
    burnRate7dTmPerDay: burn7d,
    burnRate30dTmPerDay: burn30d,
    burnRateOverallTmPerDay: burnOverall,
    forecastNextSlipDate: addDaysIso(daysToNextSlip),
    forecastNextCutDate: addDaysIso(daysToNextCut),
    forecastExhaustionDate: addDaysIso(daysToExhaustion),
    daysToNextSlip,
    daysToNextCut,
    daysToExhaustion,
    actualTmPerFtCut,
    targetTmPerFtCut: Number(status.targetTonMilesPerFtCut.toFixed(2)),
    tourBreakdown,
    operationBreakdown,
  };
}

export function auditLogbookIntegrity(params: {
  rig: Rig;
  reel: Reel;
  operations: readonly OperationEntry[];
  slipCuts: readonly SlipCutEvent[];
}): LogbookIntegrityAudit {
  const { rig, reel } = params;
  const ops = [...params.operations]
    .filter((o) => o.reelId === reel.id)
    .sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
  const scs = [...params.slipCuts]
    .filter((s) => s.reelId === reel.id)
    .sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));

  const issues: ReconciliationIssue[] = [];
  let score = 100;

  // 1. Check overdue slip/cut status
  const status = getSlipCutStatus(reel, rig.stringUpLengthFt);
  if (status.cutStatus === 'due') {
    score -= 15;
    issues.push({
      severity: 'error',
      code: 'MISSING_CUT_SUSPECTED',
      message: `Cut is overdue (${status.cutProgressPct.toFixed(1)}% of ${reel.program.targetTonMilesPerCut.toFixed(0)} TM target).`,
    });
  } else if (status.slipStatus === 'due') {
    score -= 8;
    issues.push({
      severity: 'warning',
      code: 'MISSING_CUT_SUSPECTED',
      message: `Slip is overdue (${status.slipProgressPct.toFixed(1)}% of ${reel.program.targetTonMilesPerSlip.toFixed(0)} TM target).`,
    });
  }

  // 2. Check date gaps > 3 days & duplicate operations
  const seenKeys = new Set<string>();
  let maxDrillDepth = 0;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const key = `${op.timestamp.slice(0, 10)}|${op.tour}|${op.operationType}|${Math.round(op.depthFromFt)}|${Math.round(op.depthToFt)}`;
    if (seenKeys.has(key)) {
      score -= 5;
      issues.push({
        severity: 'warning',
        code: 'DUPLICATE_SKIPPED',
        message: `Potential duplicate ${op.operationType} entry on ${op.timestamp.slice(0, 10)} (${Math.round(op.depthFromFt)}-${Math.round(op.depthToFt)} ft).`,
        date: op.timestamp.slice(0, 10),
      });
    }
    seenKeys.add(key);

    if (op.mudWeightPpg <= 0) {
      score -= 3;
      issues.push({
        severity: 'warning',
        code: 'MISSING_MUD_WEIGHT',
        message: `Operation on ${op.timestamp.slice(0, 10)} has zero/missing mud weight.`,
        date: op.timestamp.slice(0, 10),
      });
    }

    if (op.operationType === 'drilling' && op.depthToFt > 0) {
      if (maxDrillDepth > 0 && op.depthToFt + 50 < maxDrillDepth) {
        score -= 4;
        issues.push({
          severity: 'warning',
          code: 'DEPTH_REGRESSION',
          message: `Drilling depth on ${op.timestamp.slice(0, 10)} (${Math.round(op.depthToFt)} ft) is shallower than prior ${Math.round(maxDrillDepth)} ft.`,
          date: op.timestamp.slice(0, 10),
        });
      }
      maxDrillDepth = Math.max(maxDrillDepth, op.depthToFt);
    }

    if (op.hookLoadLbs && op.hookLoadLbs > 0) {
      const df = calcDesignFactor({
        ropeDiameterIn: reel.ropeDiameterIn,
        grade: reel.grade,
        hookLoadLbs: op.hookLoadLbs,
        numberOfLines: rig.numberOfLines,
      });
      if (df.designFactor < 3.0) {
        score -= 6;
        issues.push({
          severity: 'warning',
          code: 'LOW_DESIGN_FACTOR',
          message: `Fast-line design factor ${df.designFactor.toFixed(2)} < 3.0 on ${op.timestamp.slice(0, 10)}.`,
          date: op.timestamp.slice(0, 10),
        });
      }
    }

    if (i > 0) {
      const gapDays = (Date.parse(op.timestamp) - Date.parse(ops[i - 1].timestamp)) / 86_400_000;
      if (gapDays > 3) {
        issues.push({
          severity: 'info',
          code: 'DDR_GAP',
          message: `${gapDays.toFixed(1)}-day gap in operations log between ${ops[i - 1].timestamp.slice(0, 10)} and ${op.timestamp.slice(0, 10)}.`,
          date: op.timestamp.slice(0, 10),
        });
      }
    }
  }

  return {
    rigId: rig.id,
    reelId: reel.id,
    auditedAt: new Date().toISOString(),
    operationCount: ops.length,
    slipCutCount: scs.length,
    score: Math.max(0, Math.min(100, score)),
    issues,
  };
}
