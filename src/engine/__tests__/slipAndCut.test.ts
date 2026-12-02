import { describe, it, expect } from 'vitest';
import type { Reel, OperationEntry, SlipCutEvent } from '../../types/domain';
import {
  WIRE_ROPE_SPECS,
  DERRICK_CUTOFF_GUIDELINES,
  DRUM_LAP_AVOIDANCE_TOLERANCE,
  getWireRopeSpec,
  getDerrickCutOffGuideline,
  getApi9bTonMilesPerFt,
  calcDrumLapLengthFt,
  checkCutLengthDrumLap,
  getRecommendedCutLength,
  calcBlockReevingEfficiency,
  calcDesignFactor,
  buildApi9bSlipCutProgram,
  getSlipCutStatus,
  applyOperationToReel,
  applySlipCutToReel,
  recomputeReelStatsFromLogs,
  calculateOperationTonMiles,
  type ReelState,
  type OperationLogRecord,
  type SlipCutEventRecord,
} from '../index';

function makeReel(overrides: Partial<ReelState> = {}): ReelState {
  return {
    id: 'reel-1',
    initialLengthFt: 5_000,
    remainingLengthFt: 5_000,
    totalCutFt: 0,
    accumulatedSlipFtUnCut: 0,
    totalTonMiles: 0,
    tonMilesSinceLastSlip: 0,
    tonMilesSinceLastCut: 0,
    slipsSinceLastCut: 0,
    program: {
      targetTonMilesPerSlip: 500,
      slipLengthFt: 25,
      targetTonMilesPerCut: 2_000,
      cutLengthFt: 100,
      slipsBeforeCut: 4,
      warningThresholdPct: 80,
      safetyFactor: 3.5,
      minReserveLengthFt: 300,
      useApiRecommendation: true,
    },
    ...overrides,
  };
}

describe('api9bTables — Wire Rope Specs, Service Goals & Drum-Lap Avoidance', () => {
  it('contains all 8 standard rotary drilling wire rope sizes with monotonic specs', () => {
    expect(WIRE_ROPE_SPECS).toHaveLength(8);
    expect(WIRE_ROPE_SPECS.map((s) => s.label)).toEqual([
      '1"',
      '1-1/8"',
      '1-1/4"',
      '1-3/8"',
      '1-1/2"',
      '1-5/8"',
      '1-3/4"',
      '2"',
    ]);

    for (let i = 0; i < WIRE_ROPE_SPECS.length; i++) {
      const spec = WIRE_ROPE_SPECS[i];
      expect(spec.breakingStrengthEeipsTons).toBeGreaterThan(spec.breakingStrengthEipsTons);

      // Service goal TM/ft must increase strictly with safety factor 3.0 -> 5.0
      expect(spec.tonMilesPerFtBySafetyFactor[3.5]).toBeGreaterThan(
        spec.tonMilesPerFtBySafetyFactor[3.0],
      );
      expect(spec.tonMilesPerFtBySafetyFactor[4.0]).toBeGreaterThan(
        spec.tonMilesPerFtBySafetyFactor[3.5],
      );
      expect(spec.tonMilesPerFtBySafetyFactor[4.5]).toBeGreaterThan(
        spec.tonMilesPerFtBySafetyFactor[4.0],
      );
      expect(spec.tonMilesPerFtBySafetyFactor[5.0]).toBeGreaterThan(
        spec.tonMilesPerFtBySafetyFactor[4.5],
      );

      if (i > 0) {
        const prev = WIRE_ROPE_SPECS[i - 1];
        expect(spec.diameterIn).toBeGreaterThan(prev.diameterIn);
        expect(spec.weightLbFt).toBeGreaterThan(prev.weightLbFt);
        expect(spec.breakingStrengthEipsTons).toBeGreaterThan(prev.breakingStrengthEipsTons);
        expect(spec.tonMilesPerFtBySafetyFactor[3.5]).toBeGreaterThan(
          prev.tonMilesPerFtBySafetyFactor[3.5],
        );
      }
    }

    expect(getWireRopeSpec(1.375).label).toBe('1-3/8"');
    expect(getWireRopeSpec(1.5).breakingStrengthEipsTons).toBe(114.0);
  });

  it('maps all 5 API RP 9B derrick height cut-off guideline bands accurately', () => {
    expect(DERRICK_CUTOFF_GUIDELINES).toHaveLength(5);

    expect(getDerrickCutOffGuideline(90)).toMatchObject({ minCutFt: 45, maxCutFt: 60 });
    expect(getDerrickCutOffGuideline(118)).toMatchObject({ minCutFt: 60, maxCutFt: 75 });
    expect(getDerrickCutOffGuideline(131)).toMatchObject({ minCutFt: 75, maxCutFt: 90 });
    expect(getDerrickCutOffGuideline(142)).toMatchObject({ minCutFt: 95, maxCutFt: 115 });
    expect(getDerrickCutOffGuideline(160)).toMatchObject({ minCutFt: 115, maxCutFt: 140 });
  });

  it('interpolates API RP 9B Ton-Miles per foot across SF, derrick height, and rope grade', () => {
    // 1-3/8" at SF 3.5 on 142 ft derrick (baseline factor 1.0, EIPS) -> 21.0 TM/ft
    const base = getApi9bTonMilesPerFt({
      ropeDiameterIn: 1.375,
      safetyFactor: 3.5,
      derrickHeightFt: 142,
      grade: 'EIPS',
    });
    expect(base.tonMilesPerFt).toBeCloseTo(21.0, 5);
    expect(base.warnings).toHaveLength(0);

    // Midpoint SF 3.75 between 3.5 (21.0) and 4.0 (25.5) -> 23.25 TM/ft
    const midSf = getApi9bTonMilesPerFt({
      ropeDiameterIn: 1.375,
      safetyFactor: 3.75,
      derrickHeightFt: 142,
    });
    expect(midSf.tonMilesPerFt).toBeCloseTo(23.25, 5);

    // Shorter derrick (<100 ft -> 0.80) yields lower TM/ft; taller (>=148 ft -> 1.08) yields higher TM/ft
    const shortMast = getApi9bTonMilesPerFt({
      ropeDiameterIn: 1.375,
      safetyFactor: 3.5,
      derrickHeightFt: 92,
    });
    const tallDerrick = getApi9bTonMilesPerFt({
      ropeDiameterIn: 1.375,
      safetyFactor: 3.5,
      derrickHeightFt: 155,
    });
    expect(shortMast.tonMilesPerFt).toBeLessThan(base.tonMilesPerFt);
    expect(tallDerrick.tonMilesPerFt).toBeGreaterThan(base.tonMilesPerFt);

    // EEIPS receives +5% grade factor
    const eeips = getApi9bTonMilesPerFt({
      ropeDiameterIn: 1.375,
      safetyFactor: 3.5,
      derrickHeightFt: 142,
      grade: 'EEIPS IWRC',
    });
    expect(eeips.tonMilesPerFt).toBeCloseTo(21.0 * 1.05, 5);

    // Clamping warning when SF < 3.0
    const lowSf = getApi9bTonMilesPerFt({
      ropeDiameterIn: 1.375,
      safetyFactor: 2.5,
      derrickHeightFt: 142,
    });
    expect(lowSf.clampedSafetyFactor).toBe(3.0);
    expect(lowSf.warnings.length).toBeGreaterThan(0);
  });

  it('detects cut lengths within ±0.15 drum laps of an integer lap and adjusts cleanly inside API range', () => {
    // 32" drum + 1.375" rope -> lap = pi * 33.375 / 12 = 8.737554 ft
    const lapLen = calcDrumLapLengthFt(32, 1.375);
    expect(lapLen).toBeCloseTo((Math.PI * 33.375) / 12, 6);

    // 105 ft / 8.737554 = 12.017 laps -> within ±0.15 of 12 exact laps!
    const checkBad = checkCutLengthDrumLap({
      cutLengthFt: 105,
      drumDiameterIn: 32,
      ropeDiameterIn: 1.375,
      minCutFt: 95,
      maxCutFt: 115,
    });
    expect(checkBad.isNearIntegerLap).toBe(true);
    expect(checkBad.nearestIntegerLaps).toBe(12);
    expect(checkBad.fractionalOffsetFromInteger).toBeLessThanOrEqual(
      DRUM_LAP_AVOIDANCE_TOLERANCE,
    );
    expect(checkBad.warning).toBeTruthy();

    // Suggested cut must be inside [95, 115] and well clear of any integer drum lap
    expect(checkBad.suggestedCutLengthFt).toBeGreaterThanOrEqual(95);
    expect(checkBad.suggestedCutLengthFt).toBeLessThanOrEqual(115);
    const checkAdjusted = checkCutLengthDrumLap({
      cutLengthFt: checkBad.suggestedCutLengthFt,
      drumDiameterIn: 32,
      ropeDiameterIn: 1.375,
    });
    expect(checkAdjusted.isNearIntegerLap).toBe(false);
    expect(checkAdjusted.fractionalOffsetFromInteger).toBeGreaterThan(
      DRUM_LAP_AVOIDANCE_TOLERANCE,
    );

    // getRecommendedCutLength automatically applies the drum-lap adjustment
    const rec = getRecommendedCutLength({
      derrickHeightFt: 142,
      drumDiameterIn: 32,
      ropeDiameterIn: 1.375,
    });
    expect(rec.wasAdjustedForDrumLap).toBe(true);
    expect(rec.recommendedCutLengthFt).not.toBe(105);
    expect(rec.drumLapCheck.isNearIntegerLap).toBe(false);
    expect(rec.recommendedCutLengthFt).toBeGreaterThanOrEqual(95);
    expect(rec.recommendedCutLengthFt).toBeLessThanOrEqual(115);
  });

  it('computes API RP 9B block reeving efficiency and fast-line Design Factor accurately', () => {
    // Exact (K^n - 1) / (K^n * n * (K - 1)) with K = 1.04:
    expect(calcBlockReevingEfficiency(6)).toBeCloseTo(0.8737, 3);
    expect(calcBlockReevingEfficiency(8)).toBeCloseTo(0.8416, 3);
    expect(calcBlockReevingEfficiency(10)).toBeCloseTo(0.8111, 3);
    expect(calcBlockReevingEfficiency(12)).toBeCloseTo(0.7821, 3);

    // 1-3/8" EIPS (96 tons = 192,000 lbs), 10 lines, 450,000 lb hook load
    const df = calcDesignFactor({
      hookLoadLbs: 450_000,
      numberOfLines: 10,
      ropeDiameterIn: 1.375,
      grade: 'EIPS',
    });
    // Fast-line tension = 450,000 / (10 * 0.8111) ~ 55,481 lbs -> DF ~ 3.46 (>= 3.0)
    expect(df.designFactor).toBeGreaterThan(3.4);
    expect(df.designFactor).toBeLessThan(3.55);
    expect(df.meetsDrillingMin).toBe(true);
    expect(df.meetsCasingMin).toBe(true);
  });

  it('builds a coherent API RP 9B recommended Slip-and-Cut program', () => {
    const built = buildApi9bSlipCutProgram({
      ropeDiameterIn: 1.375,
      derrickHeightFt: 142,
      drumDiameterIn: 32,
      safetyFactor: 3.5,
      slipsBeforeCut: 4,
    });

    expect(built.program.cutLengthFt).toBeGreaterThanOrEqual(95);
    expect(built.program.cutLengthFt).toBeLessThanOrEqual(115);
    expect(built.cutRecommendation.drumLapCheck.isNearIntegerLap).toBe(false);
    expect(built.program.targetTonMilesPerCut).toBeCloseTo(
      built.program.cutLengthFt * built.serviceGoal.tonMilesPerFt,
      -1,
    );
    expect(built.program.targetTonMilesPerSlip).toBeCloseTo(
      built.program.targetTonMilesPerCut / 4,
      -1,
    );
  });
});

describe('slipAndCut — Status Alerts, Reducers & Log Recompute Engine', () => {
  describe('getSlipCutStatus', () => {
    it('evaluates ok, warning, and due alert states cleanly', () => {
      const okReel = makeReel({ tonMilesSinceLastSlip: 250, tonMilesSinceLastCut: 750 });
      const okStatus = getSlipCutStatus(okReel, 1_500);
      expect(okStatus.slipProgressPct).toBeCloseTo(50, 5);
      expect(okStatus.cutProgressPct).toBeCloseTo(37.5, 5);
      expect(okStatus.slipStatus).toBe('ok');
      expect(okStatus.cutStatus).toBe('ok');
      expect(okStatus.overallStatus).toBe('ok');
      expect(okStatus.remainingTonMilesToSlip).toBe(250);
      expect(okStatus.remainingTonMilesToCut).toBe(1_250);
      expect(okStatus.reserveAfterStringUpFt).toBe(3_500);
      expect(okStatus.estimatedCutsRemaining).toBe(35);
      expect(okStatus.lowReserveWarning).toBe(false);

      const warnReel = makeReel({ tonMilesSinceLastSlip: 425, tonMilesSinceLastCut: 1_700 });
      const warnStatus = getSlipCutStatus(warnReel, 1_500);
      expect(warnStatus.slipStatus).toBe('warning');
      expect(warnStatus.cutStatus).toBe('warning');
      expect(warnStatus.overallStatus).toBe('warning');

      const dueReel = makeReel({
        tonMilesSinceLastSlip: 540,
        tonMilesSinceLastCut: 2_120,
        slipsSinceLastCut: 4,
      });
      const dueStatus = getSlipCutStatus(dueReel, 1_500);
      expect(dueStatus.slipStatus).toBe('due');
      expect(dueStatus.cutStatus).toBe('due');
      expect(dueStatus.overallStatus).toBe('due');
      expect(dueStatus.remainingTonMilesToSlip).toBe(0);
      expect(dueStatus.overdueTonMilesSlip).toBe(40);
      expect(dueStatus.overdueTonMilesCut).toBe(120);
      expect(dueStatus.cutRequiredOnNextSlip).toBe(true);
    });

    it('tracks usable reserve after string-up and un-cut slips and triggers lowReserveWarning', () => {
      // 5,000 ft initial, 3,150 ft already cut -> 1,850 ft remaining
      // String-up = 1,500 ft, un-cut slips = 75 ft -> usable reserve = 275 ft <= minReserve (300 ft)
      const lowReel = makeReel({
        remainingLengthFt: 1_850,
        totalCutFt: 3_150,
        accumulatedSlipFtUnCut: 75,
        totalTonMiles: 65_000,
        tonMilesSinceLastCut: 1_000,
      });

      const status = getSlipCutStatus(lowReel, { stringUpLengthFt: 1_500 });
      expect(status.reserveAfterStringUpFt).toBe(275);
      expect(status.estimatedCutsRemaining).toBe(2); // floor(275 / 100)
      expect(status.lowReserveWarning).toBe(true);
      expect(status.overallStatus).toBe('warning');

      // Actual efficiency across completed cuts = (65,000 - 1,000) / 3,150 = 20.317 TM/ft (target = 20 TM/ft)
      expect(status.avgTonMilesPerFtCut).toBeCloseTo(64_000 / 3_150, 4);
      expect(status.targetTonMilesPerFtCut).toBeCloseTo(20, 5);
      expect(status.efficiencyRatioPct).toBeCloseTo((64_000 / 3_150 / 20) * 100, 3);
    });
  });

  describe('Pure Reducers — applyOperationToReel & applySlipCutToReel', () => {
    it('handles slip-only vs slip-and-cut cycles without mutating inputs', () => {
      const start = makeReel();
      const afterOp1 = applyOperationToReel(start, 510);
      expect(start.totalTonMiles).toBe(0); // pure / immutable
      expect(afterOp1.totalTonMiles).toBe(510);
      expect(afterOp1.tonMilesSinceLastSlip).toBe(510);
      expect(afterOp1.tonMilesSinceLastCut).toBe(510);

      // Slip-only (25 ft slipped, 0 ft cut)
      const afterSlip1 = applySlipCutToReel(afterOp1, {
        action: 'slip',
        slippedLengthFt: 25,
        cutLengthFt: 0,
      });
      expect(afterSlip1.tonMilesSinceLastSlip).toBe(0);
      expect(afterSlip1.tonMilesSinceLastCut).toBe(510); // preserved!
      expect(afterSlip1.slipsSinceLastCut).toBe(1);
      expect(afterSlip1.accumulatedSlipFtUnCut).toBe(25);
      expect(afterSlip1.totalCutFt).toBe(0);
      expect(afterSlip1.remainingLengthFt).toBe(5_000); // unchanged on slip-only

      // Another operation + Slip-and-Cut (25 ft slip, 100 ft cut)
      const afterOp2 = applyOperationToReel(afterSlip1, 1_550);
      expect(afterOp2.totalTonMiles).toBe(2_060);
      expect(afterOp2.tonMilesSinceLastSlip).toBe(1_550);
      expect(afterOp2.tonMilesSinceLastCut).toBe(2_060);

      const afterCut1 = applySlipCutToReel(afterOp2, {
        action: 'slip_and_cut',
        slippedLengthFt: 25,
        cutLengthFt: 100,
      });
      expect(afterCut1.tonMilesSinceLastSlip).toBe(0);
      expect(afterCut1.tonMilesSinceLastCut).toBe(0);
      expect(afterCut1.slipsSinceLastCut).toBe(0);
      expect(afterCut1.accumulatedSlipFtUnCut).toBe(0);
      expect(afterCut1.totalCutFt).toBe(100);
      expect(afterCut1.remainingLengthFt).toBe(4_900);
      expect(afterCut1.totalTonMiles).toBe(2_060);
    });
  });

  describe('recomputeReelStatsFromLogs', () => {
    it('replays out-of-order logs chronologically and guarantees 100% consistent cumulative stats', () => {
      // Deliberately start with stale/wrong reel numbers to prove full recompute from initial state
      const staleReel = makeReel({
        totalTonMiles: 99_999,
        tonMilesSinceLastSlip: 99_999,
        tonMilesSinceLastCut: 99_999,
        remainingLengthFt: 123,
        totalCutFt: 999,
      });

      const ops: OperationLogRecord[] = [
        // Deliberately unsorted timestamps + one entry belonging to another reel
        { id: 'op-3', reelId: 'reel-1', timestamp: '2026-01-03T12:00:00Z', tonMiles: 400 },
        { id: 'op-1', reelId: 'reel-1', timestamp: '2026-01-01T08:00:00Z', tonMiles: 520 },
        { id: 'op-other', reelId: 'reel-99', timestamp: '2026-01-02T00:00:00Z', tonMiles: 999 },
        { id: 'op-2', reelId: 'reel-1', timestamp: '2026-01-02T10:00:00Z', tonMiles: 1_480 },
      ];

      const events: SlipCutEventRecord[] = [
        // Same timestamp as op-2 -> op-2 MUST be applied BEFORE this slip_and_cut!
        {
          id: 'ev-2',
          reelId: 'reel-1',
          timestamp: '2026-01-02T10:00:00Z',
          action: 'slip_and_cut',
          slippedLengthFt: 25,
          cutLengthFt: 100,
        },
        {
          id: 'ev-1',
          reelId: 'reel-1',
          timestamp: '2026-01-01T14:00:00Z',
          action: 'slip',
          slippedLengthFt: 25,
          cutLengthFt: 0,
        },
      ];

      const res = recomputeReelStatsFromLogs(staleReel, ops, events);

      // Expected chronological sequence for reel-1:
      // 1) op-1 (+520): total=520, slip=520, cut=520
      // 2) ev-1 (slip 25ft): atEvent=520, sinceSlip=520, sinceCut=520 -> slip=0, cut=520, slips=1, accSlip=25
      // 3) op-2 (+1480): total=2000, slip=1480, cut=2000
      // 4) ev-2 (slip_and_cut 100ft): atEvent=2000, sinceSlip=1480, sinceCut=2000, avgTM/ft=20.0, rem=4900
      // 5) op-3 (+400): total=2400, slip=400, cut=400
      expect(res.reel.totalTonMiles).toBe(2_400);
      expect(res.reel.tonMilesSinceLastSlip).toBe(400);
      expect(res.reel.tonMilesSinceLastCut).toBe(400);
      expect(res.reel.slipsSinceLastCut).toBe(0);
      expect(res.reel.accumulatedSlipFtUnCut).toBe(0);
      expect(res.reel.totalCutFt).toBe(100);
      expect(res.reel.remainingLengthFt).toBe(4_900);

      // Verify per-entry running snapshots preserved original array indices
      const op1 = res.operations.find((o) => o.id === 'op-1')!;
      const op2 = res.operations.find((o) => o.id === 'op-2')!;
      const op3 = res.operations.find((o) => o.id === 'op-3')!;
      expect(op1.cumulativeReelTonMiles).toBe(520);
      expect(op2.cumulativeReelTonMiles).toBe(2_000);
      expect(op2.tonMilesSinceLastSlipAfter).toBe(1_480);
      expect(op2.tonMilesSinceLastCutAfter).toBe(2_000);
      expect(op3.cumulativeReelTonMiles).toBe(2_400);
      expect(op3.tonMilesSinceLastSlipAfter).toBe(400);
      expect(op3.tonMilesSinceLastCutAfter).toBe(400);

      const ev1 = res.slipCuts.find((e) => e.id === 'ev-1')!;
      const ev2 = res.slipCuts.find((e) => e.id === 'ev-2')!;
      expect(ev1.tonMilesAtEvent).toBe(520);
      expect(ev1.tonMilesSincePrevSlip).toBe(520);
      expect(ev1.remainingLengthAfterFt).toBe(5_000);
      expect(ev1.averageTonMilesPerFtCut).toBeUndefined();

      expect(ev2.tonMilesAtEvent).toBe(2_000);
      expect(ev2.tonMilesSincePrevSlip).toBe(1_480);
      expect(ev2.tonMilesSincePrevCut).toBe(2_000);
      expect(ev2.remainingLengthAfterFt).toBe(4_900);
      expect(ev2.averageTonMilesPerFtCut).toBeCloseTo(20.0, 6);

      // Simulate deleting op-1 and recomputing -> all downstream numbers update cleanly
      const afterDelete = recomputeReelStatsFromLogs(
        res.reel,
        ops.filter((o) => o.id !== 'op-1'),
        events,
      );
      expect(afterDelete.reel.totalTonMiles).toBe(1_880);
      const ev2After = afterDelete.slipCuts.find((e) => e.id === 'ev-2')!;
      expect(ev2After.tonMilesSincePrevCut).toBe(1_480);
      expect(ev2After.averageTonMilesPerFtCut).toBeCloseTo(14.8, 6);
    });

    it('interoperates cleanly with canonical src/types/domain.ts Reel, OperationEntry, and SlipCutEvent', () => {
      const built = buildApi9bSlipCutProgram({
        ropeDiameterIn: 1.375,
        derrickHeightFt: 142,
        drumDiameterIn: 32,
      });

      const domainReel: Reel = {
        id: 'r-domain',
        workspaceId: 'ws-1',
        rigId: 'rig-1',
        serialNumber: 'SN-2026-001',
        ropeDiameterIn: 1.375,
        construction: '6x19 Seale IWRC',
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
        program: built.program,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      };

      const opEntry: OperationEntry = {
        id: 'op-domain-1',
        workspaceId: 'ws-1',
        rigId: 'rig-1',
        reelId: 'r-domain',
        wellName: 'Well-1',
        timestamp: '2026-01-02T06:00:00Z',
        tour: 'day',
        operationType: 'drilling',
        inputMode: 'bha',
        depthFromFt: 8_000,
        depthToFt: 8_500,
        standLengthFt: 93,
        mudWeightPpg: 10.5,
        buoyancyFactor: 0.84,
        drillPipeWeightLbFt: 19.5,
        buoyedPipeWeightLbFt: 16.38,
        travelingBlockWeightLbs: 35_000,
        excessBhaWeightLbs: 32_000,
        drillingFactor: 3,
        bhaSections: [
          { id: 's1', name: 'DC', type: 'drill_collar', lengthFt: 500, weightPerFtLbs: 100 },
        ],
        tonMiles: 0,
        cumulativeReelTonMiles: 0,
        tonMilesSinceLastSlipAfter: 0,
        tonMilesSinceLastCutAfter: 0,
        createdByUid: 'u1',
        createdByName: 'Driller',
      };

      const calc = calculateOperationTonMiles(opEntry);
      opEntry.tonMiles = calc.tonMiles;

      const ev: SlipCutEvent = {
        id: 'sc-domain-1',
        workspaceId: 'ws-1',
        rigId: 'rig-1',
        reelId: 'r-domain',
        timestamp: '2026-01-02T18:00:00Z',
        tour: 'night',
        action: 'slip',
        slippedLengthFt: built.program.slipLengthFt,
        cutLengthFt: 0,
        tonMilesAtEvent: 0,
        tonMilesSincePrevSlip: 0,
        tonMilesSincePrevCut: 0,
        remainingLengthAfterFt: 5_000,
        createdByUid: 'u1',
        createdByName: 'Driller',
      };

      const recomputed = recomputeReelStatsFromLogs(domainReel, [opEntry], [ev]);
      const typedReel: Reel = recomputed.reel;
      const status = getSlipCutStatus(typedReel, 1_500);

      expect(typedReel.totalTonMiles).toBeCloseTo(calc.tonMiles, 6);
      expect(typedReel.slipsSinceLastCut).toBe(1);
      expect(typedReel.tonMilesSinceLastSlip).toBe(0);
      expect(status.slipStatus).toBe('ok');
    });
  });
});
