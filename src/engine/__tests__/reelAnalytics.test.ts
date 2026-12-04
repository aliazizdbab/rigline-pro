import { describe, it, expect } from 'vitest';
import { analyzeFleetOverview, analyzeReelForecastAndCompliance } from '../index';
import type { OperationEntry, Reel, Rig, SlipCutEvent } from '../../types/domain';

const makeRig = (id: string, name: string, activeReelId: string): Rig => ({
  id,
  workspaceId: 'ws-1',
  name,
  wellName: `W-${id}`,
  derrickHeightFt: 142,
  drumDiameterIn: 28,
  travelingBlockWeightLbs: 45_000,
  stringUpLengthFt: 1_500,
  numberOfLines: 12,
  defaultStandLengthFt: 93,
  defaultDrillingFactor: 3,
  activeReelId,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});

const makeReel = (
  id: string,
  rigId: string,
  sinceSlip: number,
  sinceCut: number,
  remainingFt = 4_500,
): Reel => ({
  id,
  workspaceId: 'ws-1',
  rigId,
  serialNumber: `SN-${id}`,
  ropeDiameterIn: 1.375,
  construction: '6x19 S IWRC',
  grade: 'EIPS',
  initialLengthFt: 5_000,
  remainingLengthFt: remainingFt,
  totalCutFt: 5_000 - remainingFt,
  accumulatedSlipFtUnCut: 0,
  totalTonMiles: sinceCut,
  tonMilesSinceLastSlip: sinceSlip,
  tonMilesSinceLastCut: sinceCut,
  slipsSinceLastCut: 1,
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
});

const makeOp = (id: string, rigId: string, reelId: string, ts: string, tm: number): OperationEntry => ({
  id,
  workspaceId: 'ws-1',
  rigId,
  reelId,
  wellName: `W-${rigId}`,
  timestamp: ts,
  tour: 'day',
  operationType: 'custom',
  inputMode: 'manual',
  depthFromFt: 0,
  depthToFt: 0,
  standLengthFt: 93,
  mudWeightPpg: 10,
  buoyancyFactor: 0.8473,
  drillPipeWeightLbFt: 19.5,
  buoyedPipeWeightLbFt: 16.5,
  travelingBlockWeightLbs: 45_000,
  excessBhaWeightLbs: 0,
  tonMiles: tm,
  cumulativeReelTonMiles: tm,
  tonMilesSinceLastSlipAfter: tm,
  tonMilesSinceLastCutAfter: tm,
  createdByUid: 'u-1',
  createdByName: 'Crew',
});

describe('reelAnalytics — Forecasting & Fleet Overview', () => {
  it('computes burn rate, slip/cut/exhaustion dates, and compliance score', () => {
    const rig = makeRig('rig-1', 'Rig 1', 'reel-1');
    const reel = makeReel('reel-1', 'rig-1', 100, 400, 4_500);
    const ops = [
      makeOp('op-1', 'rig-1', 'reel-1', '2026-02-01T12:00:00Z', 100),
      makeOp('op-2', 'rig-1', 'reel-1', '2026-02-03T12:00:00Z', 100),
    ];
    const scs: SlipCutEvent[] = [];

    const forecast = analyzeReelForecastAndCompliance({
      rig,
      reel,
      operations: ops,
      slipCuts: scs,
      nowIso: '2026-02-04T00:00:00Z',
    });

    expect(forecast.activeBurnRateTmPerDay).toBe(100);
    expect(forecast.daysToNextSlip).toBe(1);
    expect(forecast.daysToNextCut).toBe(4);
    expect(forecast.forecastNextSlipDate).toBe('2026-02-05');
    expect(forecast.forecastNextCutDate).toBe('2026-02-08');
    expect(forecast.daysToExhaustion).toBeGreaterThan(100);
    expect(forecast.complianceScorePct).toBe(100);
  });

  it('aggregates fleet-wide overdue counts, low reserve counts, and average compliance', () => {
    const rig1 = makeRig('rig-1', 'Rig 1', 'reel-1');
    const rig2 = makeRig('rig-2', 'Rig 2', 'reel-2');
    const reel1 = makeReel('reel-1', 'rig-1', 100, 400, 4_500);
    const reel2 = makeReel('reel-2', 'rig-2', 250, 900, 1_700); // overdue + low reserve (1700 - 1500 = 200 <= 350)

    const fleet = analyzeFleetOverview({
      rigs: [rig1, rig2],
      reels: [reel1, reel2],
      operations: [],
      slipCuts: [],
      nowIso: '2026-02-04T00:00:00Z',
    });

    expect(fleet.totalRigs).toBe(2);
    expect(fleet.activeRigsWithReels).toBe(2);
    expect(fleet.overdueRigsCount).toBe(1);
    expect(fleet.lowReserveRigsCount).toBe(1);
    expect(fleet.rigSummaries).toHaveLength(2);
  });
});
