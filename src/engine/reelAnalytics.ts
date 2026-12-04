/**
 * RigLine Pro — Shared Pure Reel Forecasting & Fleet Analytics Engine
 *
 * Zero external dependencies. Computes burn rates, Slip/Cut/Exhaustion forecasts,
 * and fleet-wide rig comparison summaries combining SlipCutStatus + LogbookAudit.
 */

import type { OperationEntry, Reel, Rig, SlipCutEvent } from '../types/domain';
import { auditReelLogbook } from './logbookAudit';
import { getSlipCutStatus, type SlipCutStatus } from './slipAndCut';

export interface ReelForecastResult {
  rigId: string;
  rigName: string;
  wellName: string;
  reelId: string | null;
  reelSerial: string | null;
  burnRate7dTmPerDay: number;
  burnRate30dTmPerDay: number;
  burnRateOverallTmPerDay: number;
  activeBurnRateTmPerDay: number;
  daysToNextSlip?: number;
  daysToNextCut?: number;
  daysToExhaustion?: number;
  forecastNextSlipDate?: string;
  forecastNextCutDate?: string;
  forecastExhaustionDate?: string;
  complianceScorePct: number;
  lateSlipCuts: number;
  calculationDiscrepancies: number;
  totalFindings: number;
  status: SlipCutStatus | null;
}

export interface FleetOverviewResult {
  totalRigs: number;
  activeRigsWithReels: number;
  overdueRigsCount: number;
  warningRigsCount: number;
  lowReserveRigsCount: number;
  avgCompliancePct: number;
  rigSummaries: ReelForecastResult[];
}

export function computeReelBurnRate(
  ops: readonly OperationEntry[],
  windowDays?: number,
  refNowMs = Date.now(),
): number {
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

export function analyzeReelForecastAndCompliance(params: {
  rig: Rig;
  reel: Reel | null;
  operations: readonly OperationEntry[];
  slipCuts: readonly SlipCutEvent[];
  nowIso?: string;
}): ReelForecastResult {
  const { rig, reel } = params;
  const nowMs = params.nowIso ? Date.parse(params.nowIso) : Date.now();

  if (!reel) {
    return {
      rigId: rig.id,
      rigName: rig.name,
      wellName: rig.wellName,
      reelId: null,
      reelSerial: null,
      burnRate7dTmPerDay: 0,
      burnRate30dTmPerDay: 0,
      burnRateOverallTmPerDay: 0,
      activeBurnRateTmPerDay: 0,
      complianceScorePct: 100,
      lateSlipCuts: 0,
      calculationDiscrepancies: 0,
      totalFindings: 0,
      status: null,
    };
  }

  const reelOps = params.operations.filter((o) => o.reelId === reel.id);
  const reelScs = params.slipCuts.filter((s) => s.reelId === reel.id);
  const status = getSlipCutStatus(reel, rig.stringUpLengthFt);
  const audit = auditReelLogbook({ rig, reel, operations: reelOps, slipCuts: reelScs });

  const burnRate7dTmPerDay = computeReelBurnRate(reelOps, 7, nowMs);
  const burnRate30dTmPerDay = computeReelBurnRate(reelOps, 30, nowMs);
  const burnRateOverallTmPerDay = computeReelBurnRate(reelOps, undefined, nowMs);
  const activeBurnRateTmPerDay =
    burnRate7dTmPerDay > 0
      ? burnRate7dTmPerDay
      : burnRate30dTmPerDay > 0
        ? burnRate30dTmPerDay
        : burnRateOverallTmPerDay;

  const addDaysIso = (days: number | undefined): string | undefined => {
    if (days === undefined || !Number.isFinite(days)) return undefined;
    return new Date(nowMs + Math.max(0, days) * 86_400_000).toISOString().slice(0, 10);
  };

  let daysToNextSlip: number | undefined;
  let daysToNextCut: number | undefined;
  let daysToExhaustion: number | undefined;

  if (activeBurnRateTmPerDay > 0) {
    daysToNextSlip = Number((status.remainingTonMilesToSlip / activeBurnRateTmPerDay).toFixed(1));
    daysToNextCut = Number((status.remainingTonMilesToCut / activeBurnRateTmPerDay).toFixed(1));
    if (status.estimatedCutsRemaining > 0 && reel.program.targetTonMilesPerCut > 0) {
      const totalRemainingServiceTm =
        status.remainingTonMilesToCut +
        Math.max(0, status.estimatedCutsRemaining - 1) * reel.program.targetTonMilesPerCut;
      daysToExhaustion = Number((totalRemainingServiceTm / activeBurnRateTmPerDay).toFixed(1));
    }
  }

  return {
    rigId: rig.id,
    rigName: rig.name,
    wellName: rig.wellName,
    reelId: reel.id,
    reelSerial: reel.serialNumber,
    burnRate7dTmPerDay,
    burnRate30dTmPerDay,
    burnRateOverallTmPerDay,
    activeBurnRateTmPerDay,
    daysToNextSlip,
    daysToNextCut,
    daysToExhaustion,
    forecastNextSlipDate: addDaysIso(daysToNextSlip),
    forecastNextCutDate: addDaysIso(daysToNextCut),
    forecastExhaustionDate: addDaysIso(daysToExhaustion),
    complianceScorePct: audit.summary.complianceScorePct,
    lateSlipCuts: audit.summary.lateSlipCuts,
    calculationDiscrepancies: audit.summary.calculationDiscrepancies,
    totalFindings: audit.summary.totalFindings,
    status,
  };
}

export function analyzeFleetOverview(params: {
  rigs: readonly Rig[];
  reels: readonly Reel[];
  operations: readonly OperationEntry[];
  slipCuts: readonly SlipCutEvent[];
  nowIso?: string;
}): FleetOverviewResult {
  const rigSummaries: ReelForecastResult[] = params.rigs.map((rig) => {
    const reel =
      (rig.activeReelId ? params.reels.find((r) => r.id === rig.activeReelId) : undefined) ??
      params.reels.find((r) => r.rigId === rig.id && r.status === 'active') ??
      params.reels.find((r) => r.rigId === rig.id) ??
      null;
    return analyzeReelForecastAndCompliance({
      rig,
      reel,
      operations: params.operations,
      slipCuts: params.slipCuts,
      nowIso: params.nowIso,
    });
  });

  const withReels = rigSummaries.filter((r) => r.status !== null);
  const overdueRigsCount = withReels.filter((r) => r.status?.overallStatus === 'due').length;
  const warningRigsCount = withReels.filter((r) => r.status?.overallStatus === 'warning').length;
  const lowReserveRigsCount = withReels.filter((r) => r.status?.lowReserveWarning).length;
  const avgCompliancePct =
    withReels.length > 0
      ? Math.round(
          withReels.reduce((acc, r) => acc + r.complianceScorePct, 0) / withReels.length,
        )
      : 100;

  return {
    totalRigs: params.rigs.length,
    activeRigsWithReels: withReels.length,
    overdueRigsCount,
    warningRigsCount,
    lowReserveRigsCount,
    avgCompliancePct,
    rigSummaries,
  };
}
