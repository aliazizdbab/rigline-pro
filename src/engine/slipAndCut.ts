/**
 * RigLine Pro — Slip-and-Cut Program Alert Engine & Pure Reel State Reducers
 *
 * Zero external dependencies. Structurally compatible with src/types/domain.ts
 * (Reel, SlipCutProgram, OperationEntry, SlipCutEvent) via generics so callers
 * retain their full domain types without casts.
 */

import type { SlipCutProgramConfig } from './api9bTables';

// ─── Structural Domain Interfaces ─────────────────────────────────────────────

export type AlertStatus = 'ok' | 'warning' | 'due';

export type SlipCutAction = 'slip' | 'slip_and_cut';

export interface ReelState {
  id: string;
  initialLengthFt: number;
  remainingLengthFt: number;
  totalCutFt: number;
  accumulatedSlipFtUnCut: number;
  totalTonMiles: number;
  tonMilesSinceLastSlip: number;
  tonMilesSinceLastCut: number;
  slipsSinceLastCut: number;
  program: SlipCutProgramConfig;
}

export interface OperationLogRecord {
  id: string;
  reelId?: string;
  timestamp: string;
  tonMiles: number;
  cumulativeReelTonMiles?: number;
  tonMilesSinceLastSlipAfter?: number;
  tonMilesSinceLastCutAfter?: number;
}

export interface SlipCutEventRecord {
  id?: string;
  reelId?: string;
  timestamp?: string;
  action: SlipCutAction;
  slippedLengthFt: number;
  cutLengthFt: number;
  tonMilesAtEvent?: number;
  tonMilesSincePrevSlip?: number;
  tonMilesSincePrevCut?: number;
  remainingLengthAfterFt?: number;
  averageTonMilesPerFtCut?: number;
}

export interface SlipCutStatusOptions {
  /** Length of drilling line currently strung up in the derrick/blocks (ft). Default 0. */
  stringUpLengthFt?: number;
}

export interface SlipCutStatus {
  slipProgressPct: number;
  cutProgressPct: number;
  slipStatus: AlertStatus;
  cutStatus: AlertStatus;
  overallStatus: AlertStatus;
  remainingTonMilesToSlip: number;
  remainingTonMilesToCut: number;
  overdueTonMilesSlip: number;
  overdueTonMilesCut: number;
  /** True when slipsSinceLastCut >= program.slipsBeforeCut (next maintenance must cut). */
  cutRequiredOnNextSlip: boolean;
  /** Usable un-slipped reserve remaining on the supply reel after accounting for string-up and un-cut slips. */
  reserveAfterStringUpFt: number;
  estimatedCutsRemaining: number;
  lowReserveWarning: boolean;
  /** Actual achieved Ton-Miles per foot cut across completed cuts (0 if no cuts yet). */
  avgTonMilesPerFtCut: number;
  /** Program target Ton-Miles per foot cut (targetTonMilesPerCut / cutLengthFt). */
  targetTonMilesPerFtCut: number;
  /** Actual efficiency vs target percentage (100% = right on API target). */
  efficiencyRatioPct: number;
}

export interface RecomputeReelResult<
  TReel extends ReelState,
  TOp extends OperationLogRecord,
  TEvent extends SlipCutEventRecord,
> {
  reel: TReel;
  operations: TOp[];
  slipCuts: TEvent[];
}

// ─── Status & Alert Evaluation ────────────────────────────────────────────────

function evaluateThresholdStatus(progressPct: number, warningThresholdPct: number): AlertStatus {
  if (progressPct >= 100) return 'due';
  if (progressPct >= warningThresholdPct) return 'warning';
  return 'ok';
}

function maxAlertStatus(a: AlertStatus, b: AlertStatus): AlertStatus {
  const rank: Record<AlertStatus, number> = { ok: 0, warning: 1, due: 2 };
  return rank[a] >= rank[b] ? a : b;
}

/**
 * Computes real-time slip-and-cut progress, alert thresholds, usable supply-reel reserve,
 * estimated cuts remaining, and actual vs. target TM/ft efficiency for a reel.
 *
 * Second argument accepts either a numeric stringUpLengthFt or { stringUpLengthFt }.
 */
export function getSlipCutStatus(
  reel: ReelState,
  stringUpOrOptions?: number | SlipCutStatusOptions,
): SlipCutStatus {
  const stringUpLengthFt =
    typeof stringUpOrOptions === 'number'
      ? Math.max(0, stringUpOrOptions)
      : Math.max(0, stringUpOrOptions?.stringUpLengthFt ?? 0);

  const prog = reel.program;
  const warningThresholdPct = Number.isFinite(prog.warningThresholdPct)
    ? Math.min(100, Math.max(0, prog.warningThresholdPct))
    : 80;

  const targetSlip = Math.max(0, prog.targetTonMilesPerSlip);
  const targetCut = Math.max(0, prog.targetTonMilesPerCut);
  const tmSinceSlip = Math.max(0, reel.tonMilesSinceLastSlip);
  const tmSinceCut = Math.max(0, reel.tonMilesSinceLastCut);

  const slipProgressPct = targetSlip > 0 ? (tmSinceSlip / targetSlip) * 100 : 0;
  const cutProgressPct = targetCut > 0 ? (tmSinceCut / targetCut) * 100 : 0;

  const slipStatus = evaluateThresholdStatus(slipProgressPct, warningThresholdPct);
  const cutStatus = evaluateThresholdStatus(cutProgressPct, warningThresholdPct);

  const cutRequiredOnNextSlip =
    prog.slipsBeforeCut > 0 && reel.slipsSinceLastCut >= prog.slipsBeforeCut;

  const remainingTonMilesToSlip = Math.max(0, targetSlip - tmSinceSlip);
  const remainingTonMilesToCut = Math.max(0, targetCut - tmSinceCut);
  const overdueTonMilesSlip = Math.max(0, tmSinceSlip - targetSlip);
  const overdueTonMilesCut = Math.max(0, tmSinceCut - targetCut);

  // Supply reel usable reserve = intact rope remaining - derrick string-up - un-cut line already slipped onto drum
  const reserveAfterStringUpFt = Math.max(
    0,
    reel.remainingLengthFt - stringUpLengthFt - Math.max(0, reel.accumulatedSlipFtUnCut),
  );

  const cutLen = Math.max(0, prog.cutLengthFt);
  const estimatedCutsRemaining = cutLen > 0 ? Math.floor(reserveAfterStringUpFt / cutLen) : 0;

  const minReserveThreshold =
    prog.minReserveLengthFt > 0 ? prog.minReserveLengthFt : cutLen;
  const lowReserveWarning =
    minReserveThreshold > 0
      ? reserveAfterStringUpFt <= minReserveThreshold
      : reserveAfterStringUpFt <= 0;

  // Achieved TM/ft across completed cuts (excluding active un-cut ton-miles since last cut)
  const completedCutTonMiles = Math.max(0, reel.totalTonMiles - tmSinceCut);
  const avgTonMilesPerFtCut =
    reel.totalCutFt > 0 ? completedCutTonMiles / reel.totalCutFt : 0;
  const targetTonMilesPerFtCut = cutLen > 0 ? targetCut / cutLen : 0;
  const efficiencyRatioPct =
    targetTonMilesPerFtCut > 0 && reel.totalCutFt > 0
      ? (avgTonMilesPerFtCut / targetTonMilesPerFtCut) * 100
      : 0;

  let overallStatus = maxAlertStatus(slipStatus, cutStatus);
  if (lowReserveWarning && overallStatus === 'ok') {
    overallStatus = 'warning';
  }

  return {
    slipProgressPct,
    cutProgressPct,
    slipStatus,
    cutStatus,
    overallStatus,
    remainingTonMilesToSlip,
    remainingTonMilesToCut,
    overdueTonMilesSlip,
    overdueTonMilesCut,
    cutRequiredOnNextSlip,
    reserveAfterStringUpFt,
    estimatedCutsRemaining,
    lowReserveWarning,
    avgTonMilesPerFtCut,
    targetTonMilesPerFtCut,
    efficiencyRatioPct,
  };
}

// ─── Pure Reel State Reducers ─────────────────────────────────────────────────

/**
 * Pure reducer: applies a logged drilling/tripping/casing operation's ton-miles to a reel.
 */
export function applyOperationToReel<T extends ReelState>(reel: T, tonMiles: number): T {
  const delta = Number.isFinite(tonMiles) ? Math.max(0, tonMiles) : 0;
  return {
    ...reel,
    totalTonMiles: reel.totalTonMiles + delta,
    tonMilesSinceLastSlip: reel.tonMilesSinceLastSlip + delta,
    tonMilesSinceLastCut: reel.tonMilesSinceLastCut + delta,
  };
}

/**
 * Pure reducer: applies a Slip-only or Slip-and-Cut maintenance event to a reel.
 *
 * Invariants:
 *  - 'slip': resets tonMilesSinceLastSlip -> 0, increments slipsSinceLastCut & accumulatedSlipFtUnCut;
 *            does NOT alter totalCutFt, remainingLengthFt, or tonMilesSinceLastCut.
 *  - 'slip_and_cut': resets tonMilesSinceLastSlip, tonMilesSinceLastCut, slipsSinceLastCut,
 *            and accumulatedSlipFtUnCut -> 0; increases totalCutFt by cutLengthFt and
 *            recomputes remainingLengthFt = max(0, initialLengthFt - totalCutFt).
 */
export function applySlipCutToReel<T extends ReelState>(
  reel: T,
  event: Pick<SlipCutEventRecord, 'action' | 'slippedLengthFt' | 'cutLengthFt'>,
): T {
  const slippedFt = Number.isFinite(event.slippedLengthFt)
    ? Math.max(0, event.slippedLengthFt)
    : 0;
  const cutFt = Number.isFinite(event.cutLengthFt) ? Math.max(0, event.cutLengthFt) : 0;

  if (event.action === 'slip') {
    return {
      ...reel,
      tonMilesSinceLastSlip: 0,
      slipsSinceLastCut: reel.slipsSinceLastCut + 1,
      accumulatedSlipFtUnCut: reel.accumulatedSlipFtUnCut + slippedFt,
    };
  }

  // 'slip_and_cut'
  const newTotalCutFt = reel.totalCutFt + cutFt;
  const newRemainingLengthFt = Math.max(0, reel.initialLengthFt - newTotalCutFt);

  return {
    ...reel,
    totalCutFt: newTotalCutFt,
    remainingLengthFt: newRemainingLengthFt,
    accumulatedSlipFtUnCut: 0,
    tonMilesSinceLastSlip: 0,
    tonMilesSinceLastCut: 0,
    slipsSinceLastCut: 0,
  };
}

// ─── Full Chronological Log Replay / Consistency Engine ───────────────────────

function parseTimestampMs(ts: string | undefined): number {
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

type TimelineItem<TOp extends OperationLogRecord, TEvent extends SlipCutEventRecord> =
  | { kind: 'operation'; index: number; timeMs: number; rawTs: string; item: TOp }
  | { kind: 'slip_cut'; index: number; timeMs: number; rawTs: string; item: TEvent };

/**
 * Deterministically replays all operations and slip/cut events for a reel in chronological order
 * from a clean initial state (0 TM, initialLengthFt intact).
 *
 * Guarantees 100% consistency after creating, editing, backdating, or deleting any log entry:
 *  - Returns updated `reel` with exact cumulative counters
 *  - Returns updated `operations` (same array order as input) with refreshed running snapshots
 *  - Returns updated `slipCuts` (same array order as input) with refreshed event snapshots & TM/ft
 *
 * Tie-breaking: if an operation and a slip/cut share the exact same timestamp, the operation
 * is applied before the slip/cut (reflecting field workflow: finish operation -> perform slip/cut).
 */
export function recomputeReelStatsFromLogs<
  TReel extends ReelState,
  TOp extends OperationLogRecord,
  TEvent extends SlipCutEventRecord,
>(
  reel: TReel,
  operations: readonly TOp[],
  slipCuts: readonly TEvent[],
): RecomputeReelResult<TReel, TOp, TEvent> {
  // Filter to matching reel if reelId is populated on records; preserve original indices for output
  const updatedOps: TOp[] = operations.map((op) => ({ ...op }));
  const updatedEvents: TEvent[] = slipCuts.map((ev) => ({ ...ev }));

  const timeline: TimelineItem<TOp, TEvent>[] = [];

  for (let i = 0; i < updatedOps.length; i++) {
    const op = updatedOps[i];
    if (op.reelId !== undefined && op.reelId !== reel.id) continue;
    timeline.push({
      kind: 'operation',
      index: i,
      timeMs: parseTimestampMs(op.timestamp),
      rawTs: op.timestamp ?? '',
      item: op,
    });
  }

  for (let i = 0; i < updatedEvents.length; i++) {
    const ev = updatedEvents[i];
    if (ev.reelId !== undefined && ev.reelId !== reel.id) continue;
    timeline.push({
      kind: 'slip_cut',
      index: i,
      timeMs: parseTimestampMs(ev.timestamp),
      rawTs: ev.timestamp ?? '',
      item: ev,
    });
  }

  timeline.sort((a, b) => {
    if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
    if (a.rawTs !== b.rawTs) return a.rawTs < b.rawTs ? -1 : 1;
    // Operations precede slip/cut events occurring at the exact same timestamp
    if (a.kind !== b.kind) return a.kind === 'operation' ? -1 : 1;
    return a.index - b.index;
  });

  // Start from fresh initial reel counters
  let currentReel: TReel = {
    ...reel,
    remainingLengthFt: Math.max(0, reel.initialLengthFt),
    totalCutFt: 0,
    accumulatedSlipFtUnCut: 0,
    totalTonMiles: 0,
    tonMilesSinceLastSlip: 0,
    tonMilesSinceLastCut: 0,
    slipsSinceLastCut: 0,
  };

  for (const entry of timeline) {
    if (entry.kind === 'operation') {
      currentReel = applyOperationToReel(currentReel, entry.item.tonMiles);
      updatedOps[entry.index] = {
        ...entry.item,
        cumulativeReelTonMiles: currentReel.totalTonMiles,
        tonMilesSinceLastSlipAfter: currentReel.tonMilesSinceLastSlip,
        tonMilesSinceLastCutAfter: currentReel.tonMilesSinceLastCut,
      };
    } else {
      const ev = entry.item;
      const tonMilesAtEvent = currentReel.totalTonMiles;
      const tonMilesSincePrevSlip = currentReel.tonMilesSinceLastSlip;
      const tonMilesSincePrevCut = currentReel.tonMilesSinceLastCut;

      currentReel = applySlipCutToReel(currentReel, ev);

      const cutFt = Number.isFinite(ev.cutLengthFt) ? Math.max(0, ev.cutLengthFt) : 0;
      const averageTonMilesPerFtCut =
        ev.action === 'slip_and_cut' && cutFt > 0
          ? tonMilesSincePrevCut / cutFt
          : undefined;

      updatedEvents[entry.index] = {
        ...ev,
        tonMilesAtEvent,
        tonMilesSincePrevSlip,
        tonMilesSincePrevCut,
        remainingLengthAfterFt: currentReel.remainingLengthFt,
        averageTonMilesPerFtCut,
      };
    }
  }

  return {
    reel: currentReel,
    operations: updatedOps,
    slipCuts: updatedEvents,
  };
}
