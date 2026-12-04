import { describe, it, expect } from 'vitest';
import {
  auditReelLogbook,
  calculateOperationTonMiles,
  evaluateSlipCutCompliance,
  recomputeReelStatsFromLogs,
} from '../index';
import type { OperationEntry, Reel, Rig, SlipCutEvent } from '../../types/domain';

const rig: Rig = {
  id: 'rig-1',
  workspaceId: 'ws-1',
  name: 'Rig 42',
  wellName: 'WELL-1',
  derrickHeightFt: 142,
  drumDiameterIn: 28,
  travelingBlockWeightLbs: 45_000,
  stringUpLengthFt: 1_500,
  numberOfLines: 12,
  defaultStandLengthFt: 93,
  defaultDrillingFactor: 3,
  activeReelId: 'reel-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const baseReel: Reel = {
  id: 'reel-1',
  workspaceId: 'ws-1',
  rigId: 'rig-1',
  serialNumber: 'REEL-001',
  ropeDiameterIn: 1.375,
  construction: '6x19 S IWRC',
  grade: 'EIPS',
  initialLengthFt: 5_000,
  remainingLengthFt: 5_000,
  totalCutFt: 0,
  accumulatedSlipFtUnCut: 0,
  totalTonMiles: 0,
  tonMilesSinceLastSlip: 0,
  tonMilesSinceLastCut: 0,
  slipsSinceLastCut: 0,
  installedDate: '2026-01-01',
  status: 'active',
  program: {
    targetTonMilesPerSlip: 200,
    slipLengthFt: 30,
    targetTonMilesPerCut: 800,
    cutLengthFt: 100,
    slipsBeforeCut: 3,
    warningThresholdPct: 80,
    safetyFactor: 3.5,
    minReserveLengthFt: 350,
    useApiRecommendation: true,
  },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

function makeOp(overrides: Partial<OperationEntry> = {}): OperationEntry {
  const calc = calculateOperationTonMiles({
    operationType: overrides.operationType ?? 'drilling',
    inputMode: overrides.inputMode ?? 'quick',
    calculationMethod: overrides.calculationMethod ?? 'api_rp_9b',
    depthFromFt: overrides.depthFromFt ?? 8_000,
    depthToFt: overrides.depthToFt ?? 9_000,
    standLengthFt: overrides.standLengthFt ?? 93,
    mudWeightPpg: overrides.mudWeightPpg ?? 11,
    drillPipeWeightLbFt: overrides.drillPipeWeightLbFt ?? 19.5,
    travelingBlockWeightLbs: overrides.travelingBlockWeightLbs ?? 45_000,
    excessBhaWeightLbs: overrides.excessBhaWeightLbs ?? 25_000,
    drillingFactor: overrides.drillingFactor ?? 3,
  });

  return {
    id: overrides.id ?? 'op-1',
    workspaceId: 'ws-1',
    rigId: 'rig-1',
    reelId: 'reel-1',
    wellName: 'WELL-1',
    timestamp: overrides.timestamp ?? '2026-01-02T12:00:00Z',
    tour: overrides.tour ?? 'day',
    operationType: overrides.operationType ?? 'drilling',
    inputMode: overrides.inputMode ?? 'quick',
    calculationMethod: overrides.calculationMethod ?? 'api_rp_9b',
    depthFromFt: overrides.depthFromFt ?? 8_000,
    depthToFt: overrides.depthToFt ?? 9_000,
    standLengthFt: overrides.standLengthFt ?? 93,
    mudWeightPpg: overrides.mudWeightPpg ?? 11,
    buoyancyFactor: overrides.buoyancyFactor ?? calc.buoyancyFactor,
    drillPipeWeightLbFt: overrides.drillPipeWeightLbFt ?? 19.5,
    buoyedPipeWeightLbFt: overrides.buoyedPipeWeightLbFt ?? calc.buoyedPipeWeightLbFt,
    travelingBlockWeightLbs: overrides.travelingBlockWeightLbs ?? 45_000,
    excessBhaWeightLbs: overrides.excessBhaWeightLbs ?? calc.excessBhaWeightLbs,
    drillingFactor: overrides.drillingFactor ?? 3,
    tonMiles: overrides.tonMiles ?? calc.tonMiles,
    cumulativeReelTonMiles: 0,
    tonMilesSinceLastSlipAfter: 0,
    tonMilesSinceLastCutAfter: 0,
    createdByUid: 'u-1',
    createdByName: overrides.createdByName ?? 'Driller A',
  };
}

function makeSc(overrides: Partial<SlipCutEvent> = {}): SlipCutEvent {
  return {
    id: overrides.id ?? 'sc-1',
    workspaceId: 'ws-1',
    rigId: 'rig-1',
    reelId: 'reel-1',
    timestamp: overrides.timestamp ?? '2026-01-02T18:00:00Z',
    tour: overrides.tour ?? 'day',
    action: overrides.action ?? 'slip',
    slippedLengthFt: overrides.slippedLengthFt ?? 30,
    cutLengthFt: overrides.cutLengthFt ?? 0,
    tonMilesAtEvent: overrides.tonMilesAtEvent ?? 200,
    tonMilesSincePrevSlip: overrides.tonMilesSincePrevSlip ?? 200,
    tonMilesSincePrevCut: overrides.tonMilesSincePrevCut ?? 200,
    remainingLengthAfterFt: 5_000,
    createdByUid: 'u-1',
    createdByName: overrides.createdByName ?? 'Toolpusher B',
  };
}

describe('logbookAudit — Unified Timeline, Compliance & Ton-Mile Audit', () => {
  it('evaluates Slip & Cut timing bands (on_time 85-105%, early <85%, late >105%), lengths & slipsBeforeCut', () => {
    const onTime = evaluateSlipCutCompliance(makeSc({ tonMilesSincePrevSlip: 195 }), baseReel, 0);
    expect(onTime.timingStatus).toBe('on_time');
    expect(onTime.severity).toBe('ok');

    const early = evaluateSlipCutCompliance(makeSc({ tonMilesSincePrevSlip: 120 }), baseReel, 0);
    expect(early.timingStatus).toBe('early');
    expect(early.deltaTonMiles).toBeCloseTo(-80, 4);
    expect(early.findings.some((f) => f.code === 'SLIP_EARLY')).toBe(true);

    const late = evaluateSlipCutCompliance(
      makeSc({ action: 'slip_and_cut', cutLengthFt: 100, tonMilesSincePrevCut: 950 }),
      baseReel,
      2,
    );
    expect(late.timingStatus).toBe('late');
    expect(late.deltaTonMiles).toBeCloseTo(150, 4);
    expect(late.findings.some((f) => f.code === 'CUT_LATE')).toBe(true);

    const exceededSlips = evaluateSlipCutCompliance(
      makeSc({ action: 'slip', slippedLengthFt: 15, tonMilesSincePrevSlip: 200 }),
      baseReel,
      3,
    );
    expect(exceededSlips.slipsBeforeCutExceeded).toBe(true);
    expect(exceededSlips.findings.some((f) => f.code === 'SLIP_LENGTH_MISMATCH')).toBe(true);
    expect(exceededSlips.findings.some((f) => f.code === 'SLIPS_BEFORE_CUT_EXCEEDED')).toBe(true);
  });

  it('detects Ton-Mile calculation discrepancies, depth gaps, and merges timeline chronologically', () => {
    const op1 = makeOp({
      id: 'op-1',
      operationType: 'round_trip',
      timestamp: '2026-01-01T10:00:00Z',
      depthFromFt: 0,
      depthToFt: 10_000,
    });
    const op1Drill = makeOp({
      id: 'op-1b',
      operationType: 'drilling',
      timestamp: '2026-01-01T14:00:00Z',
      depthFromFt: 8_000,
      depthToFt: 8_500,
    });
    const sc1 = makeSc({
      id: 'sc-1',
      timestamp: '2026-01-01T18:00:00Z',
    });
    const op2 = makeOp({
      id: 'op-2',
      timestamp: '2026-01-02T10:00:00Z',
      depthFromFt: 8_700, // 200 ft gap after 8500
      depthToFt: 9_100,
      tonMiles: 99.99, // deliberate discrepancy
      createdByName: 'Driller C',
      tour: 'night',
    });

    const replayed = recomputeReelStatsFromLogs(baseReel, [op1, op1Drill, op2], [sc1]);
    const result = auditReelLogbook({
      rig,
      reel: replayed.reel,
      operations: replayed.operations,
      slipCuts: replayed.slipCuts,
    });

    expect(result.timelineChronological.map((i) => i.id)).toEqual(['op-1', 'op-1b', 'sc-1', 'op-2']);
    expect(result.summary.lateSlipCuts).toBe(1);
    expect(result.summary.calculationDiscrepancies).toBe(1);
    expect(result.summary.depthOrGapWarnings).toBe(1);
    expect(result.operationAudits['op-2'].hasDiscrepancy).toBe(true);
    expect(result.operationAudits['op-2'].apiRp9bTonMiles).toBeDefined();
    expect(result.operationAudits['op-2'].nwdTonMiles).toBeDefined();
    expect(result.summary.complianceScorePct).toBeLessThan(100);
    expect(result.summary.findings.some((f) => f.actorName === 'Driller C' && f.tour === 'night')).toBe(true);
  });
});
